import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(p, "utf8");
const lib = await import("../src/lib/image-download.ts");
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

test("image download host allowlist: EVA media only, SSRF shapes rejected", () => {
  delete process.env.EVA_IMAGE_DOWNLOAD_HOSTS;
  assert.equal(lib.imageDownloadUrl("https://media.eveapis.com/a/b.png?sig=x").hostname, "media.eveapis.com");
  for (const bad of [
    "https://evil.example.com/x.png",
    "https://media.eveapis.com.evil.example.com/x.png",
    "http://media.eveapis.com/x.png",
    "https://user:pass@media.eveapis.com/x.png",
    "https://media.eveapis.com:8443/x.png",
    "https://127.0.0.1/x.png",
    "https://localhost/x.png",
  ]) assert.throws(() => lib.imageDownloadUrl(bad), /host/, bad);
  process.env.EVA_IMAGE_DOWNLOAD_HOSTS = "cdn.example.com";
  assert.throws(() => lib.imageDownloadUrl("https://media.eveapis.com/x.png"), /host/);
  assert.equal(lib.imageDownloadUrl("https://cdn.example.com/x.png").hostname, "cdn.example.com");
  process.env.EVA_IMAGE_DOWNLOAD_HOSTS = "not a host";
  assert.throws(() => lib.imageDownloadUrl("https://cdn.example.com/x.png"), /host/);
  delete process.env.EVA_IMAGE_DOWNLOAD_HOSTS;
});

test("proxy fetch: bytes sniffed, redirects/expired/non-image rejected", async () => {
  const ok = async () => new Response(PNG, { headers: { "content-type": "text/html" } });
  const img = await lib.fetchImageForDownload("https://media.eveapis.com/x.png?sig=1", ok);
  assert.equal(img.contentType, "image/png");
  assert.equal(img.extension, "png");
  assert.deepEqual(img.bytes, PNG);
  await assert.rejects(
    lib.fetchImageForDownload("https://media.eveapis.com/x.png",
      async () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/" } })),
    /redirect/);
  await assert.rejects(
    lib.fetchImageForDownload("https://media.eveapis.com/x.png",
      async () => new Response("gone", { status: 410 })),
    /expired/);
  await assert.rejects(
    lib.fetchImageForDownload("https://media.eveapis.com/x.png",
      async () => new Response("<html>nope</html>", { headers: { "content-type": "image/png" } })),
    /not_image/);
  await assert.rejects(
    lib.fetchImageForDownload("https://evil.example.com/x.png", ok), /host/);
});

test("data URI images (b64 result / demo svg) download without network", async () => {
  const b64 = Buffer.from(PNG).toString("base64");
  const img = await lib.fetchImageForDownload(`data:image/png;base64,${b64}`);
  assert.equal(img.extension, "png");
  const svg = await lib.fetchImageForDownload(
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg'></svg>"));
  assert.equal(svg.extension, "svg");
  await assert.rejects(lib.fetchImageForDownload("data:text/html;base64,PHNjcmlwdD4="), /host/);
  assert.equal(lib.imageDownloadFilename("abcd1234-ef", 0, "png"), "keylife-image-abcd1234-1.png");
});

test("route: login + ownership + attachment; page uses same-origin links incl. history", () => {
  const route = read("src/app/api/image/download/[id]/route.ts");
  assert.match(route, /getCurrentUser/);
  assert.match(route, /owns\(req, user, task\)/);
  assert.match(route, /task\.mode !== "mock" && !user/);
  assert.match(route, /Content-Disposition.*attachment/);
  assert.match(route, /fetchImageForDownload/);
  const page = read("src/app/image/page.tsx");
  assert.match(page, /\/api\/image\/download\//);
  assert.match(page, /downloadHref\(task\.id, i\)/);
  assert.match(page, /downloadHref\(upscaled\.id, 0\)/);
  assert.match(page, /downloadHref\(h\.id, i\)/);
  assert.doesNotMatch(page, /href=\{img\} download/);
  assert.doesNotMatch(page, /href=\{upscaled\.images\[0\]\} download/);
});
