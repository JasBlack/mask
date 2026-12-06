// The big files the tracker needs (MediaPipe's wasm runtime and models, the rtmw3d engine's models), downloaded
// once and kept in the browser's Cache Storage. The browser's own cache is not enough: GitHub Pages tells it to keep
// files for ten minutes, every deploy changes every file's tag, and phones drop large files from it. Kept here, a
// repeat visit reads them from the device, even after a deploy.
//
// A file is kept under the address it was fetched from. Anything that can change at the same address (the wasm
// runtime, with each MediaPipe release) carries a version in its key: see `versioned`.

// (named before the app was renamed Mask; renaming it would make every visitor download the tracker again)
const CACHE = 'mask-layer-models-v1';

/**
 * The bytes of the first of `urls` that answers (the app's own copy first, then any fallback), from the cache when
 * they were fetched before.
 * @param {string[]} urls relative to the page, or absolute
 * @param {{ key?: string, onProgress?: (received: number, total: number) => void }} [o]
 *   key: what to keep it under (by default its address); onProgress: bytes so far, and the size when it is known
 * @returns {Promise<Uint8Array>}
 */
export async function fetchCached(urls, { key, onProgress } = {}) {
  const list = (Array.isArray(urls) ? urls : [urls]).map((u) => new URL(u, document.baseURI).href);
  const cacheKey = new URL(key ?? list[0], document.baseURI).href;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* no cache storage (a private window): fetch every time */ }
  try {
    const hit = await cache?.match(cacheKey);
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      onProgress?.(bytes.length, bytes.length);
      return bytes;
    }
  } catch { /* an unreadable entry: fetch it again */ }
  let lastError = null;
  for (const url of list) {
    try {
      const res = await fetch(url);
      const type = res.headers.get('content-type') || '';
      // a static host answers a missing file with its 404 page: not the file
      if (!res.ok || type.includes('text/html')) throw new Error(`${res.status} for ${url}`);
      const bytes = await readAll(res, onProgress);
      try { await cache?.put(cacheKey, new Response(bytes, { headers: { 'content-type': type || 'application/octet-stream' } })); } catch { /* full: fetched again next time */ }
      return bytes;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('nothing to fetch');
}

/** A key for a file whose content changes with `version` at the same address. */
export const versioned = (path, version) => `${path}?v=${encodeURIComponent(version)}`;

async function readAll(res, onProgress) {
  // the size the server states is the compressed one when it compresses; the bytes counted are not
  const stated = Number(res.headers.get('content-length')) || 0;
  const total = res.headers.get('content-encoding') ? 0 : stated;
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    onProgress?.(bytes.length, bytes.length);
    return bytes;
  }
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress?.(got, total);
  }
  const bytes = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  onProgress?.(got, got);
  return bytes;
}
